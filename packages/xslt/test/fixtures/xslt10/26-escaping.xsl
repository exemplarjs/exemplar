<?xml version="1.0"?>
<!-- Output escaping: disable-output-escaping, CDATA sections, and characters the encoding cannot hold. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
    xmlns:dc="http://purl.org/dc/elements/1.1/" exclude-result-prefixes="dc">
  <xsl:output method="xml" omit-xml-declaration="yes" encoding="US-ASCII" cdata-section-elements="script"/>
  <xsl:template match="/catalog">
    <out>
      <raw><xsl:text disable-output-escaping="yes">&lt;b&gt;bold&lt;/b&gt; &amp;amp;</xsl:text></raw>
      <escaped><xsl:text>&lt;b&gt; &amp; "quotes"</xsl:text></escaped>
      <script>if (a &lt; b) {}</script>
      <names><xsl:value-of select="book[3]/dc:title"/> / <xsl:value-of select="book[5]/author[1]"/></names>
      <attr value="{book[5]/author[1]} &amp; &lt;x&gt; &quot;q&quot;"/>
    </out>
  </xsl:template>
</xsl:stylesheet>
