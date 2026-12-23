<?xml version="1.0"?>
<!-- xsl:copy-of of nodes and of attributes, xsl:copy of elements in a namespace, and copies of comments and processing instructions. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
    xmlns:dc="http://purl.org/dc/elements/1.1/">
  <xsl:output method="xml" omit-xml-declaration="yes"/>
  <xsl:template match="/">
    <out>
      <xsl:copy-of select="/catalog/@updated"/>
      <xsl:copy-of select="/processing-instruction() | /catalog/comment()"/>
      <xsl:copy-of select="/catalog/book[2]"/>
      <attributes><xsl:copy-of select="/catalog/book[3]/@*"/></attributes>
      <xsl:apply-templates select="/catalog/book[1]/dc:title"/>
    </out>
  </xsl:template>
  <xsl:template match="dc:title">
    <xsl:copy>
      <xsl:attribute name="length"><xsl:value-of select="string-length()"/></xsl:attribute>
      <xsl:value-of select="."/>
    </xsl:copy>
  </xsl:template>
</xsl:stylesheet>
