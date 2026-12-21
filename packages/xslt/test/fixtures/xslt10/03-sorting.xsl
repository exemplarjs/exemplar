<?xml version="1.0"?>
<!-- Sorting by number, descending, with prices that are not numbers; by text; and by several keys. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
    xmlns:dc="http://purl.org/dc/elements/1.1/" exclude-result-prefixes="dc">
  <xsl:output method="text"/>
  <xsl:template match="/catalog">
    <xsl:text>By price:&#10;</xsl:text>
    <xsl:for-each select="book">
      <xsl:sort select="price" data-type="number" order="descending"/>
      <xsl:value-of select="concat(price, ' ', dc:title, '&#10;')"/>
    </xsl:for-each>
    <xsl:text>By title:&#10;</xsl:text>
    <xsl:for-each select="book">
      <xsl:sort select="dc:title"/>
      <xsl:value-of select="concat(dc:title, '&#10;')"/>
    </xsl:for-each>
    <xsl:text>By genre, then year:&#10;</xsl:text>
    <xsl:for-each select="book">
      <xsl:sort select="@genre"/>
      <xsl:sort select="year" data-type="number"/>
      <xsl:value-of select="concat(@genre, ' ', year, '&#10;')"/>
    </xsl:for-each>
    <xsl:text>Authors, by the first of each book:&#10;</xsl:text>
    <xsl:for-each select="book">
      <xsl:sort select="author"/>
      <xsl:value-of select="concat(author, '&#10;')"/>
    </xsl:for-each>
  </xsl:template>
</xsl:stylesheet>
